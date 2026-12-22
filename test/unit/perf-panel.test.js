import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";

const strings = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));
globalThis.game = {
  i18n: {
    localize: key => strings[key] ?? key,
    format: (key, data) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => data[name])
  }
};

const { perfView } = await import("../../scripts/ui/settings/perf-panel.js");

const frames = {
  ms: 1000, frames: 60,
  interval: { mean: 16.7, p95: 18.25, worst: 33.4 },
  cost: { mean: 8.34, p95: 9.6, worst: 21.5, frames: 60, over: 1 },
  own: { mean: 3.5, p95: 4, worst: 12.4 }, rest: { mean: 4.84, p95: 5.6, worst: 9.1 },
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

  test("the headline: the rate, then Foundry's time, Penumbra's and the total", () => {
    expect(view.stats.map(({ text, value, unit }) => [text, value, unit])).toEqual([
      ["fps", "60", undefined], ["Foundry", "4.8", "ms"], ["Penumbra", "3.5", "ms"], ["Total", "8.3", "ms"]
    ]);
    expect(warned(view.stats)).toEqual([]);
  });
  test("a mean frame over 16.7 ms marks the total", () => {
    const slow = { ...frames, cost: { ...frames.cost, mean: 20 } };
    expect(warned(perfView({ frames: slow, softShadows, failures: 0 }).stats)).toEqual(["Total"]);
  });
  test("the times: Foundry, Penumbra, its effects by plain name, and the total", () => {
    expect(rows(view.times)).toEqual([
      ["Foundry", "4.8", "9.1"], ["Penumbra", "3.5", "12.4"],
      ["Soft shadows", "2.5", "6.1"], ["Volumetric air", "0.8", "1.9"], ["Bounce light", "0.2", "12.0"],
      ["Total", "8.3", "21.5"]
    ]);
  });
  test("the total is the sum of the two figures above it, as they read", () => {
    const { stats } = perfView({ frames: { ...frames, rest: { ...frames.rest, mean: 1.14 }, own: { ...frames.own, mean: 0.84 }, cost: { ...frames.cost, mean: 1.98 } }, softShadows, failures: 0 });
    expect(stats.slice(1).map(({ value }) => value)).toEqual(["1.1", "0.8", "1.9"]);
  });
  test("a time too small for one decimal reads <0.1, so work that ran never reads as none", () => {
    const view = perfView({ frames: { ...frames, own: { mean: 0.02, p95: 0.03, worst: 0.04 } }, softShadows, failures: 0 });
    expect(rows(view.times)[1]).toEqual(["Penumbra", "<0.1", "<0.1"]);
  });
  test("what 60 fps allows, and the frames that took longer", () => {
    expect(values(view.limits)).toEqual({ "60 fps allows": "16.7 ms", "Slow frames": "1 of 60" });
    expect(warned(view.limits)).toEqual(["Slow frames"]);
  });
  test("no percentage is on show", () => {
    expect(JSON.stringify([view.stats, view.times.rows.map(({ values: cells }) => cells), view.limits])).not.toContain("%");
  });
  test("one row sums an effect's pieces, and its tooltip lists them", () => {
    const work = [...frames.work, { id: "softShadows.viewRefit", slot: null, msPerFrame: 0.7, msPerRun: 21, worst: 22.8, runs: 2 }];
    const row = perfView({ frames: { ...frames, work }, softShadows, failures: 0 }).times.rows.find(({ text }) => text === "Soft shadows");
    expect(row).toMatchObject({ values: ["3.2", "22.8"], tip: "In the last second: softShadows.masks 60×, 2.5 ms each; softShadows.viewRefit 2×, 21.0 ms each." });
  });
  test("Soft Shadows leads whatever it costs, and effects that cost next to nothing keep one order", () => {
    const order = (air, masks, plan) => perfView({ frames: { ...frames, work: frames.work.map((piece, i) => ({ ...piece, msPerFrame: [air, masks, plan][i] })) }, softShadows, failures: 0 })
      .times.rows.slice(2, -1).map(({ text }) => text);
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
    const idle = perfView({ frames: { ms: 1000, frames: 0, interval: null, cost: null, own: null, rest: null, work: [] }, softShadows: null, failures: 0 });
    expect(Object.values(values(idle.stats))).toEqual(["–", "–", "–", "–"]);
    expect(rows(idle.times)).toEqual([["Foundry", "–", "–"], ["Penumbra", "–", "–"], ["Total", "–", "–"]]);
  });
  test("every string the panel uses is in the language file", () => {
    expect(JSON.stringify([view, perfView({ frames, softShadows, failures: 2 })])).not.toContain("PENUMBRA.");
  });
});
