import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const strings = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));
globalThis.game = {
  i18n: {
    localize: key => strings[key] ?? key,
    format: (key, data) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => data[name])
  }
};

const { perfSections } = await import("../../scripts/ui/perf-panel.js");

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
const section = (sections, title) => sections.find(s => s.title === title);

describe("the performance panel's sections", () => {
  const sections = perfSections({ frames, softShadows, failures: 0 });

  test("the frame: its interval, its rate against 60 fps, and Penumbra's script as a share of it", () => {
    expect(section(sections, "Frame").rows).toEqual([
      ["Frame interval", "16.70 ms mean, 18.25 ms 95th, 33.40 ms worst"],
      ["Frame rate", "60 fps (60 fps is 16.7 ms a frame)"],
      ["Frame cost", "8.34 ms mean, 9.60 ms 95th, 21.50 ms worst"],
      ["Against the budget", "50% of 16.7 ms; 1 of 60 frames over"],
      ["Penumbra's script", "3.50 ms a frame, 21% of the interval"]
    ]);
  });
  test("the work, costliest first, with its slot where it has one", () => {
    expect(section(sections, "Penumbra's work in a frame").rows).toEqual([
      ["softShadows.masks (draw)", "2.50", "2.50", "6.10", "60"],
      ["volumes.air (update)", "0.80", "0.80", "1.90", "60"],
      ["bounce.plan", "0.20", "12.00", "12.00", "1"]
    ]);
  });
  test("the masks: draws, draws put off, texture memory and the wall caches", () => {
    expect(section(sections, "Soft shadow masks").rows).toEqual([
      ["Masks drawn", "12.3 a second"],
      ["Draws put off to the next frame", "0 a second"],
      ["Mask textures", "48.0 MB of a 64.0 MB budget, for 40 lights, the largest 1920 px a side"],
      ["Mask density", "As Quality sets it"],
      ["Wall caches", "80.0 hits and 0.5 misses a second, 3 built"]
    ]);
  });
  test("masks over the budget show the factor their texels grew by", () => {
    const over = { ...softShadows, masks: { ...softShadows.masks, texelFactor: 1.414 } };
    expect(section(perfSections({ frames, softShadows: over, failures: 0 }), "Soft shadow masks").rows[3]).toEqual(["Mask density", "Texels 1.41× larger, to fit the budget"]);
  });
  test("no failures reads None; some give the count and where to look", () => {
    expect(section(sections, "Failures").rows).toEqual([["Reported this session", "None"]]);
    expect(section(perfSections({ frames, softShadows, failures: 2 }), "Failures").rows[0][1]).toBe("2: see api.status().failures");
  });
  test("with Soft Shadows off there is no mask section", () => {
    expect(section(perfSections({ frames, softShadows: null, failures: 0 }), "Soft shadow masks")).toBeUndefined();
  });
  test("a second with no frame drawn says so and shows no figures", () => {
    const idle = perfSections({ frames: { ms: 1000, frames: 0, interval: null, cost: null, work: [] }, softShadows: null, failures: 0 });
    expect(section(idle, "Frame").rows.map(row => row[1])).toEqual(["No frame was drawn", "–", "–", "–", "–"]);
    expect(section(idle, "Penumbra's work in a frame").rows).toEqual([]);
  });
  test("every string the panel uses is in the language file", () => {
    const flat = JSON.stringify([sections, perfSections({ frames, softShadows, failures: 2 })]);
    expect(flat).not.toContain("PENUMBRA.");
  });
});
